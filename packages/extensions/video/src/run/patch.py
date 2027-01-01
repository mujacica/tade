"""Kokoro's model with the sound lengths it already works out given back as a second output.

patch.py <model in> <model out>. The times of the words on screen come from those lengths.
"""
import sys

import onnx
from onnx import TensorProto, helper

model = onnx.load(sys.argv[1])
clips = [node for node in model.graph.node if node.name == '/encoder/Clip']
if len(clips) != 1:
    sys.exit('this is not the Kokoro model these tools were written for')
model.graph.node.append(helper.make_node('Identity', [clips[0].output[0]], ['duration']))
model.graph.output.append(helper.make_tensor_value_info('duration', TensorProto.FLOAT, None))
onnx.save(model, sys.argv[2])
